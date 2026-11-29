-- 0952_progress_groups_setting (R2-3 follow-up, contract 0.15.952): the default grouping and the milestone weights of the progress cards are
-- editable in Settings > Dashboard. Mirror: db/sql/951_progress_groups_setting.sql (kept byte-identical).
--
-- Setting dashboard.progress_groups = {"group": "region"|"contractor", "weights": {"<milestone code>": number}}. An empty weights object means equal
-- weights (the behaviour of GET /dashboard/progress-groups before this setting). Only a guarded reader and a guarded writer are added:
--   1. progress_groups_json(): group, weights, the milestone list to weigh (active stage codes with names), version, updated_at, updated_by.
--   2. admin_save_progress_groups(group, weights, reason, version): admin.settings edit for all regions, a reason, If-Match, one audit row
--      `progress_groups_update` with before and after. Weights: milestone codes that exist, numbers above 0 and at most 100.
-- Nothing stored is recomputed: the curves are drawn from baseline and actual dates when the card opens. No new table.

CREATE OR REPLACE FUNCTION progress_groups_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; v jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.progress_groups';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'group', CASE WHEN v ->> 'group' = 'contractor' THEN 'contractor' ELSE 'region' END,
    'weights', CASE WHEN jsonb_typeof(v -> 'weights') = 'object' THEN v -> 'weights' ELSE '{}'::jsonb END,
    'milestones', coalesce((SELECT jsonb_agg(jsonb_build_object('code', m.code, 'name_en', m.name_en, 'name_ar', m.name_ar) ORDER BY m.seq, m.code)
                              FROM (SELECT DISTINCT ON (code) code, name_en, name_ar, seq FROM public.stage_definitions WHERE is_active ORDER BY code, seq) m), '[]'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_progress_groups(p_group text, p_weights jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; w jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.progress_groups', jsonb_build_object('group', 'region', 'weights', '{}'::jsonb), 'R2-3: default grouping (region or contractor) and the milestone weights of the progress cards.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.progress_groups' FOR UPDATE;
  cur := public.progress_groups_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_group IS NULL OR p_group NOT IN ('region', 'contractor') THEN
    errs := errs || public.reg_err_item('/group', 'invalid', 'region or contractor.');
  END IF;
  IF p_weights IS NULL OR jsonb_typeof(p_weights) <> 'object' THEN
    errs := errs || public.reg_err_item('/weights', 'invalid', 'An object of milestone code to weight.');
  ELSE
    FOR k, w IN SELECT * FROM jsonb_each(p_weights) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.stage_definitions WHERE code = k) THEN
        errs := errs || public.reg_err_item('/weights/' || k, 'unknown_milestone', 'Not a milestone code.');
      ELSIF jsonb_typeof(w) <> 'number' OR (w #>> '{}')::numeric <= 0 OR (w #>> '{}')::numeric > 100 THEN
        errs := errs || public.reg_err_item('/weights/' || k, 'invalid', 'A number above 0 and at most 100.');
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by' - 'milestones';
  UPDATE public.settings SET value = jsonb_build_object('group', p_group, 'weights', p_weights), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.progress_groups';
  after := public.progress_groups_json();
  PERFORM public.log_audit_write('progress_groups_update', 'setting', 'dashboard.progress_groups', before, after - 'updated_at' - 'updated_by' - 'milestones', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['progress_groups_json()', 'admin_save_progress_groups(text,jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['progress_groups_json()', 'admin_save_progress_groups(text,jsonb,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
