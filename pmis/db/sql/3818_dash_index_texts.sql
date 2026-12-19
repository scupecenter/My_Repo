-- 3818_dash_index_texts (contract 0.15.3818): the wording and band edges of the SPI and CPI labels are editable in Settings > Dashboard.
-- Mirror: apps/api/prisma/migrations/3818_dash_index_texts/migration.sql (kept byte-identical).
--
-- One new setting, dashboard.index_texts: {"lower":0.95,"upper":1.05,"texts_en":{},"texts_ar":{},"version":0}. An empty text means the built-in wording.
-- Allowed text keys: spi.ahead, spi.on, spi.behind, spi.explain, cpi.ahead, cpi.on, cpi.behind, cpi.explain (up to 200 characters each).
-- A guarded reader and a guarded writer only (the pattern of dashboard.health_bands, migration 0574): admin.settings edit for all regions, a reason, If-Match
-- (the version is kept inside the setting), one audit row with before and after. No table, no grant widened.

CREATE OR REPLACE FUNCTION dash_index_texts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  -- Door rule (pure reader): a signed-in person, or a signed background job (no person, via job, with a job name). Anyone else is refused.
  IF public.app_actor() IS NULL AND NOT (public.app_ctx_user() IS NULL AND coalesce(public.app_ctx_via(), '') = 'job' AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL) THEN
    RAISE EXCEPTION 'dash_index_texts_json: a signed-in user or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.index_texts';
  v := coalesce(s.value::jsonb, '{}'::jsonb);
  RETURN jsonb_build_object(
    'lower', coalesce((v ->> 'lower')::numeric, 0.95),
    'upper', coalesce((v ->> 'upper')::numeric, 1.05),
    'texts_en', coalesce(v -> 'texts_en', '{}'::jsonb),
    'texts_ar', coalesce(v -> 'texts_ar', '{}'::jsonb),
    'version', coalesce((v ->> 'version')::int, 0),
    'updated_at', s.updated_at,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_dash_index_texts(p_lower numeric, p_upper numeric, p_texts_en jsonb, p_texts_ar jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; lang text; obj jsonb; k text; allowed text[] := ARRAY['spi.ahead','spi.on','spi.behind','spi.explain','cpi.ahead','cpi.on','cpi.behind','cpi.explain'];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.index_texts', '{"lower":0.95,"upper":1.05,"texts_en":{},"texts_ar":{},"version":0}',
          'Wording and band edges of the SPI and CPI labels on the dashboard (3818). Empty text = built-in wording.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.index_texts' FOR UPDATE;
  cur := public.dash_index_texts_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_lower IS NULL OR p_lower <= 0 OR p_lower > 10 THEN errs := errs || public.reg_err_item('/lower', 'invalid', 'A number above 0 up to 10.'); END IF;
  IF p_upper IS NULL OR p_upper <= 0 OR p_upper > 10 THEN errs := errs || public.reg_err_item('/upper', 'invalid', 'A number above 0 up to 10.'); END IF;
  IF jsonb_array_length(errs) = 0 AND p_lower >= p_upper THEN errs := errs || public.reg_err_item('/lower', 'invalid_order', 'The lower edge must be below the upper edge.'); END IF;
  FOREACH lang IN ARRAY ARRAY['texts_en', 'texts_ar'] LOOP
    obj := CASE lang WHEN 'texts_en' THEN p_texts_en ELSE p_texts_ar END;
    IF obj IS NULL OR jsonb_typeof(obj) <> 'object' THEN
      errs := errs || public.reg_err_item('/' || lang, 'invalid', 'An object of texts.');
    ELSE
      FOR k IN SELECT jsonb_object_keys(obj) LOOP
        IF NOT (k = ANY (allowed)) THEN errs := errs || public.reg_err_item('/' || lang || '/' || left(k, 40), 'unknown_key', 'Unknown text.');
        ELSIF jsonb_typeof(obj -> k) <> 'string' OR char_length(obj ->> k) > 200 THEN errs := errs || public.reg_err_item('/' || lang || '/' || k, 'invalid', 'A text of up to 200 characters.');
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings
     SET value = jsonb_build_object('lower', p_lower, 'upper', p_upper,
           'texts_en', (SELECT coalesce(jsonb_object_agg(key, btrim(value)) FILTER (WHERE btrim(value) <> ''), '{}'::jsonb) FROM jsonb_each_text(p_texts_en)),
           'texts_ar', (SELECT coalesce(jsonb_object_agg(key, btrim(value)) FILTER (WHERE btrim(value) <> ''), '{}'::jsonb) FROM jsonb_each_text(p_texts_ar)),
           'version', v + 1),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'dashboard.index_texts';
  after := public.dash_index_texts_json();
  PERFORM public.log_audit_write('dash_index_texts_update', 'setting', 'dashboard.index_texts', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dash_index_texts_json()', 'admin_save_dash_index_texts(numeric,numeric,jsonb,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['dash_index_texts_json()', 'admin_save_dash_index_texts(numeric,numeric,jsonb,jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
