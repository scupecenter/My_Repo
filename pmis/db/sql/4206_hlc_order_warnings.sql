-- HLC order warnings: a settings-driven date-order check for optical fiber, like the GECOL one (records review 2026-12-05, gap G-C6;
-- docs/plans/2026-12-05-hlc-order-warnings.md).
-- Grid power has gecol.order_warnings (062, Q151): chains of date fields in their expected order, reviewer warnings, Settings screen. Optical fiber had
-- only the two hardcoded blocking rules (041: TX test before installation, in-service before TX test) and no setting. This adds the setting
-- hlc.order_warnings {enabled, chains, version}, seeded OFF with a draft chain (HLC approval, link received, installation, TX link test, in service) until the HLC team
-- confirms it, the reader hlc_order_warnings_json(), the writer admin_save_hlc_order_warnings(), and the check hlc_order_warnings(jsonb) that joins the
-- reviewer warnings (code hlc_order, never blocking). The two blocking rules stay as they are.
-- Mirror: apps/api/prisma/migrations/4206_hlc_order_warnings/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at) VALUES
  ('hlc.order_warnings',
   '{"enabled": false, "chains": [["hlc_approval_date", "link_received_date", "installation_date", "tx_link_tested_date", "in_service_date"]], "version": 1}'::jsonb,
   'G-C6: reviewer warnings on the order of the HLC (optical fiber) dates. Each chain lists HLC date fields in their expected order (a step without a date is skipped). Draft order, off until the HLC team confirms it. The two blocking rules (TX test, in service) are unchanged.',
   now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION hlc_order_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN '{"enabled": false, "chains": [], "version": 0}'::jsonb || coalesce(public.calc_setting('hlc.order_warnings', '{}'::jsonb), '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION hlc_field_label(p_code text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT f.label_en FROM public.register_fields f WHERE f.register_key = 'hlc' AND f.code = p_code), p_code);
END $$;

CREATE OR REPLACE FUNCTION hlc_order_warnings(p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.hlc_order_cfg(); w jsonb := '[]'::jsonb; chain jsonb; code text; d date; prev date; prev_code text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN RETURN w; END IF;
  FOR chain IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cfg -> 'chains') = 'array' THEN cfg -> 'chains' ELSE '[]'::jsonb END) LOOP
    prev := NULL; prev_code := NULL;
    CONTINUE WHEN jsonb_typeof(chain) <> 'array';
    FOR code IN SELECT * FROM jsonb_array_elements_text(chain) LOOP
      BEGIN d := (p_data ->> code)::date; EXCEPTION WHEN others THEN d := NULL; END;
      CONTINUE WHEN d IS NULL;
      IF prev IS NOT NULL AND d < prev THEN
        w := w || jsonb_build_array(jsonb_build_object('path', '/data/' || code, 'code', 'hlc_order', 'related_path', '/data/' || prev_code,
          'message', public.hlc_field_label(code) || ' is before ' || public.hlc_field_label(prev_code) || '.'));
      ELSE
        prev := d; prev_code := code;
      END IF;
    END LOOP;
  END LOOP;
  RETURN w;
END $$;

-- The reviewer warnings of an HLC record gain the order check (wrap, once).
DO $$
BEGIN
  IF to_regprocedure('public.reg_warnings_pre_4206(uuid)') IS NULL THEN
    ALTER FUNCTION reg_warnings(uuid) RENAME TO reg_warnings_pre_4206;
    CREATE FUNCTION reg_warnings(p_record uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
    BEGIN
      IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
      RETURN public.reg_warnings_pre_4206(p_record)
             || coalesce((SELECT public.hlc_order_warnings(r.data) FROM public.register_records r
                           WHERE r.id = p_record AND r.register_key = 'hlc' AND public.app_region_read(r.is_global, r.region_id)), '[]'::jsonb);
    END $f$;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION hlc_order_warnings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN (SELECT jsonb_build_object('enabled', coalesce((c ->> 'enabled')::boolean, false), 'chains', coalesce(c -> 'chains', '[]'::jsonb),
    'version', coalesce((c ->> 'version')::int, 0), 'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'hlc.order_warnings'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'hlc.order_warnings'),
    'fields', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'label_en', f.label_en, 'label_ar', f.label_ar) ORDER BY f.sort_order), '[]'::jsonb)
               FROM public.register_fields f WHERE f.register_key = 'hlc' AND f.field_type = 'date' AND f.is_active))
  FROM (SELECT public.hlc_order_cfg() AS c) x);
END $$;

CREATE OR REPLACE FUNCTION admin_save_hlc_order_warnings(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; chain jsonb; el jsonb; i int; j int; seen text[]; dates text[]; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.settings WHERE key = 'hlc.order_warnings' FOR UPDATE;
  cur := public.hlc_order_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  SELECT coalesce(array_agg(f.code), ARRAY[]::text[]) INTO dates FROM public.register_fields f WHERE f.register_key = 'hlc' AND f.field_type = 'date' AND f.is_active;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object with enabled and chains.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled', 'chains') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'chains') IS DISTINCT FROM 'array' THEN
    errs := errs || public.reg_err_item('/chains', 'required', 'The list of chains is required (it may be empty).');
  ELSIF jsonb_array_length(p_config -> 'chains') > 10 THEN
    errs := errs || public.reg_err_item('/chains', 'too_many', 'At most 10 chains.');
  ELSE
    i := 0;
    FOR chain IN SELECT * FROM jsonb_array_elements(p_config -> 'chains') LOOP
      IF jsonb_typeof(chain) <> 'array' OR jsonb_array_length(chain) < 2 OR jsonb_array_length(chain) > 20 THEN
        errs := errs || public.reg_err_item('/chains/' || i, 'invalid', 'A chain lists 2 to 20 HLC date fields in their expected order.');
      ELSE
        seen := ARRAY[]::text[]; j := 0;
        FOR el IN SELECT * FROM jsonb_array_elements(chain) LOOP
          IF jsonb_typeof(el) <> 'string' OR NOT ((el #>> '{}') = ANY (dates)) THEN
            errs := errs || public.reg_err_item('/chains/' || i || '/' || j, 'unknown_field', 'Not a date field of the HLC register.');
          ELSIF (el #>> '{}') = ANY (seen) THEN
            errs := errs || public.reg_err_item('/chains/' || i || '/' || j, 'duplicate', 'This field is listed twice in the chain.');
          ELSE seen := seen || (el #>> '{}'); END IF;
          j := j + 1;
        END LOOP;
      END IF;
      i := i + 1;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.hlc_order_warnings_json() - 'fields' - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('hlc.order_warnings', jsonb_build_object('enabled', p_config -> 'enabled', 'chains', p_config -> 'chains', 'version', v + 1),
          'G-C6: reviewer warnings on the order of the HLC dates (migration 4206).', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.hlc_order_warnings_json();
  PERFORM public.log_audit_write('hlc_order_warnings_update', 'setting', 'hlc.order_warnings', before, after - 'fields' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['hlc_order_cfg()', 'hlc_field_label(text)', 'hlc_order_warnings(jsonb)', 'reg_warnings(uuid)', 'reg_warnings_pre_4206(uuid)',
                           'hlc_order_warnings_json()', 'admin_save_hlc_order_warnings(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION reg_warnings_pre_4206(uuid) FROM pmis_app;
    GRANT EXECUTE ON FUNCTION reg_warnings(uuid), hlc_order_warnings_json(), admin_save_hlc_order_warnings(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
