-- 1310_dash_score_texts (R2-15): the wording of the 0-100 score labels (good, watch, poor) and their one-line explanations is editable in Settings > Dashboard,
-- in the same setting as the SPI and CPI wording (dashboard.index_texts, migration 1051). Only the list of allowed text keys grows:
-- score.green.label, score.green.explain, score.amber.label, score.amber.explain, score.red.label, score.red.explain (up to 200 characters each).
-- An empty text means the built-in wording. Same guard, reason, If-Match version and audit row as before. Must run after 1051.
-- Mirror: db/sql/1310_dash_score_texts.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION admin_save_dash_index_texts(p_lower numeric, p_upper numeric, p_texts_en jsonb, p_texts_ar jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; lang text; obj jsonb; k text; allowed text[] := ARRAY['spi.ahead','spi.on','spi.behind','spi.explain','cpi.ahead','cpi.on','cpi.behind','cpi.explain','score.green.label','score.green.explain','score.amber.label','score.amber.explain','score.red.label','score.red.explain'];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.index_texts', '{"lower":0.95,"upper":1.05,"texts_en":{},"texts_ar":{},"version":0}',
          'Wording and band edges of the SPI and CPI labels on the dashboard (1051). Empty text = built-in wording.', now())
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
DECLARE f text := 'admin_save_dash_index_texts(numeric,numeric,jsonb,jsonb,text,integer)';
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
  END IF;
END $$;
