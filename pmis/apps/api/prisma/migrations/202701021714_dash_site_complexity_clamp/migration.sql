-- 202701021714_dash_site_complexity_clamp (contract 0.15.9371, DAY1-16b): the lower and upper bound of the derived site-complexity
-- coefficient as Settings fields. Mirror: db/sql/202701021714_dash_site_complexity_clamp.sql (kept byte-identical).
--
-- 0593/0879 clamp every derived coefficient to [0.25, 4] with the numbers written inside the two build functions. This
-- moves them into the setting dashboard.site_complexity_clamp ({"min": 0.25, "max": 4}, default the same numbers, so
-- nothing changes until an admin saves other bounds). The derivation itself (applicable weight over the project
-- average) is untouched.
--   1. dash_complexity_min() / dash_complexity_max(): the two bounds, falling back to 0.25 and 4.
--   2. dash_build_items and dash_build_items_snap read them instead of the literals (guarded string patch, idempotent).
--   3. dash_site_complexity_weighting_json() also returns min_coefficient and max_coefficient.
--   4. admin_save_dash_site_complexity_weighting(enabled, min, max, reason, version): same guards as 4682 (admin.settings
--      edit for all regions, reason, If-Match, one audit row dash_site_complexity_weighting_update with before and
--      after). A null bound keeps the current one. Rules: 0.05 <= min <= 1 <= max <= 20.

CREATE OR REPLACE FUNCTION dash_complexity_min() RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT (value ->> 'min')::numeric FROM public.settings WHERE key = 'dashboard.site_complexity_clamp'), 0.25)
$$;

CREATE OR REPLACE FUNCTION dash_complexity_max() RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT (value ->> 'max')::numeric FROM public.settings WHERE key = 'dashboard.site_complexity_clamp'), 4)
$$;

-- ------------------------------------------------------------------ the build functions read the bounds
DO $$
DECLARE def text;
  old_c text := 'greatest(0.25, least(4::numeric, w / a))';
  new_c text := 'greatest(public.dash_complexity_min(), least(public.dash_complexity_max(), w / a))';
BEGIN
  def := pg_get_functiondef('public.dash_build_items(date, uuid, boolean)'::regprocedure);
  IF position('dash_complexity_min' IN def) = 0 THEN
    IF position(old_c IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items() has no coefficient clamp to patch'; END IF;
    EXECUTE replace(def, old_c, new_c);
  END IF;
  def := pg_get_functiondef('public.dash_build_items_snap(date, uuid)'::regprocedure);
  IF position('dash_complexity_min' IN def) = 0 THEN
    IF position(old_c IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items_snap() has no coefficient clamp to patch'; END IF;
    EXECUTE replace(def, old_c, new_c);
  END IF;
END $$;

-- ------------------------------------------------------------------ reader
CREATE OR REPLACE FUNCTION dash_site_complexity_weighting_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.site_complexity_weighting';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value #>> '{}')::boolean, true),
    'min_coefficient', public.dash_complexity_min(),
    'max_coefficient', public.dash_complexity_max(),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

-- ------------------------------------------------------------------ writer
CREATE OR REPLACE FUNCTION admin_save_dash_site_complexity_weighting(p_enabled boolean, p_min numeric, p_max numeric, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int; nmin numeric; nmax numeric; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN errs := errs || public.reg_err_item('/enabled', 'required', 'On or off.'); END IF;
  nmin := coalesce(p_min, public.dash_complexity_min());
  nmax := coalesce(p_max, public.dash_complexity_max());
  IF nmin < 0.05 OR nmin > 1 THEN errs := errs || public.reg_err_item('/min_coefficient', 'out_of_range', 'From 0.05 to 1.'); END IF;
  IF nmax < 1 OR nmax > 20 THEN errs := errs || public.reg_err_item('/max_coefficient', 'out_of_range', 'From 1 to 20.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.site_complexity_weighting', 'true'::jsonb, 'Weigh the cross-site progress figures by the derived site-complexity coefficients (0593); off pins every coefficient to 1.', now())
  ON CONFLICT (key) DO NOTHING;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.site_complexity_clamp', '{"min": 0.25, "max": 4}'::jsonb, 'Lower and upper bound of the derived site-complexity coefficient (9371).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.site_complexity_weighting' FOR UPDATE;
  cur := public.dash_site_complexity_weighting_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = to_jsonb(p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.site_complexity_weighting';
  UPDATE public.settings SET value = jsonb_build_object('min', nmin, 'max', nmax), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.site_complexity_clamp';
  after := public.dash_site_complexity_weighting_json();
  PERFORM public.log_audit_write('dash_site_complexity_weighting_update', 'setting', 'dashboard.site_complexity_weighting', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dash_complexity_min()', 'dash_complexity_max()', 'admin_save_dash_site_complexity_weighting(boolean,numeric,numeric,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['dash_complexity_min()', 'dash_complexity_max()', 'admin_save_dash_site_complexity_weighting(boolean,numeric,numeric,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;
