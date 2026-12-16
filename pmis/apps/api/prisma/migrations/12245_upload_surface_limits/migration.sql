-- 12245_upload_surface_limits (file protection items 4+5, Ahmed 2026-12-16): the files.limits setting
-- grows the per-surface upload rate, the daily upload quota and the company-document type list, and
-- the company file ceiling drops from 200 MB to 50 MB so no upload surface receives 200 MB in memory.
-- Mirror: db/sql/12245_upload_surface_limits.sql (kept identical).
--
-- Why: Connect had two attachment paths with two ceilings (25 MB settings-driven, 100 MB parser-only)
-- and company documents had no type list of their own and a 200 MB in-memory receive ceiling; no
-- surface had a rate limit or an upload quota. The API now checks one policy per surface before the
-- bytes are stored (common/upload-surface-limits); this migration only widens the one settings door
-- (file_limits_json / admin_save_file_limits, 2771) so an admin owns the numbers and the type list.
-- Defaults: rate 30/minute, quota 1024 MB/day per person per surface, company types = every
-- magic-bytes-provable document/image type (no video). A stored company_file_max_mb above 50 is
-- clamped to 50 on read and can no longer be saved.
-- No table, no permission key, no role. Same definer pattern as 2771.

CREATE OR REPLACE FUNCTION file_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; m jsonb;
  d jsonb := '{"company_file_max_mb": 25, "media_export_max_items": 1000, "presence_minutes": 5, "finance_scan_max_rows": 200,
    "upload_rate_per_minute": 30, "upload_quota_mb_per_day": 1024,
    "company_file_allowed_types": ["pdf","jpg","png","heic","gif","webp","tiff","xlsx","docx","pptx","eml","msg","svg","txt"]}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'files.limits';
  m := d || coalesce(s.value, '{}'::jsonb);
  -- The 50 MB in-memory ceiling (12245) wins over any older stored value.
  IF (m ->> 'company_file_max_mb') ~ '^[0-9]+$' AND (m ->> 'company_file_max_mb')::int > 50 THEN
    m := jsonb_set(m, ARRAY['company_file_max_mb'], '50'::jsonb);
  END IF;
  RETURN m || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_file_limits(p_limits jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; lo int; hi int; clean jsonb := '{}'::jsonb;
  num_keys CONSTANT text[] := ARRAY['company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows', 'upload_rate_per_minute', 'upload_quota_mb_per_day'];
  type_choices CONSTANT text[] := ARRAY['pdf','jpg','png','heic','gif','webp','tiff','xlsx','docx','pptx','eml','msg','svg','txt'];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('files.limits', '{}'::jsonb, 'Files and exports limits: company file size and types, per-surface upload rate and daily quota, media export size, online presence minutes and the finance control row cap.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'files.limits' FOR UPDATE;
  cur := public.file_limits_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_limits IS NULL OR jsonb_typeof(p_limits) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_limits) LOOP
      IF k <> ALL (num_keys || ARRAY['company_file_allowed_types']) THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY num_keys LOOP
      IF NOT (p_limits ? k) THEN
        -- A caller that predates 12245 keeps the current value of the new keys.
        IF k IN ('upload_rate_per_minute', 'upload_quota_mb_per_day') THEN
          clean := clean || jsonb_build_object(k, (cur ->> k)::int);
          CONTINUE;
        END IF;
      END IF;
      lo := CASE k WHEN 'company_file_max_mb' THEN 1 WHEN 'media_export_max_items' THEN 10 WHEN 'presence_minutes' THEN 1
                   WHEN 'upload_rate_per_minute' THEN 1 WHEN 'upload_quota_mb_per_day' THEN 10 ELSE 50 END;
      hi := CASE k WHEN 'company_file_max_mb' THEN 50 WHEN 'media_export_max_items' THEN 5000 WHEN 'presence_minutes' THEN 60
                   WHEN 'upload_rate_per_minute' THEN 600 WHEN 'upload_quota_mb_per_day' THEN 102400 ELSE 5000 END;
      IF jsonb_typeof(p_limits -> k) IS DISTINCT FROM 'number' OR (p_limits ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number.');
      ELSIF (p_limits ->> k)::int NOT BETWEEN lo AND hi THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', format('%s to %s.', lo, hi));
      ELSE
        clean := clean || jsonb_build_object(k, (p_limits ->> k)::int);
      END IF;
    END LOOP;
    IF NOT (p_limits ? 'company_file_allowed_types') THEN
      clean := clean || jsonb_build_object('company_file_allowed_types', cur -> 'company_file_allowed_types');
    ELSIF jsonb_typeof(p_limits -> 'company_file_allowed_types') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_limits -> 'company_file_allowed_types') NOT BETWEEN 1 AND 14
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_limits -> 'company_file_allowed_types') e(x) WHERE x <> ALL (type_choices)) THEN
      errs := errs || public.reg_err_item('/company_file_allowed_types', 'invalid', 'A list of company document file types.');
    ELSE
      clean := clean || jsonb_build_object('company_file_allowed_types',
        (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(p_limits -> 'company_file_allowed_types') e(x)));
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'files.limits';
  after := public.file_limits_json();
  PERFORM public.log_audit_write('file_limits_update', 'setting', 'files.limits', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['file_limits_json()', 'admin_save_file_limits(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
