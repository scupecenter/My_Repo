-- 11722_telecom_compute_board_pack: compute wiring for the twelve telecom
-- dictionary keys (9647) into the one pmo_metric_values store, plus the
-- governance board pack register with rendering/scheduling settings.
-- Basis, named honestly: no On-Air date column exists on sites, so actual is
-- completed sites, planned is the non-cancelled total, scope readiness is
-- scope-flagged sites completed over scope-flagged sites, contractor is the
-- outsourced CW delivery model. cost_per_on_air is stored unavailable until
-- finance cost lands; no number is invented. Off by default.
-- Mirror: prisma migration (byte-identical). RESET: packs DELETE; setting KEEP.
CREATE TABLE IF NOT EXISTS public.pmo_board_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 60),
  title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar text CHECK (title_ar IS NULL OR char_length(title_ar) <= 200),
  period text NOT NULL CHECK (char_length(btrim(period)) BETWEEN 1 AND 40),
  sections jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sections) = 'array'),
  rendered text NOT NULL, generated_at timestamptz NOT NULL DEFAULT now(),
  generated_by uuid REFERENCES public.users (id)
);
INSERT INTO public.settings (key, value, description, updated_by, updated_at) VALUES
 ('reports.board_pack', '{"enabled":false,"cadence":"monthly","day_of_month":1,"hour_utc":6,"format":"markdown","sections":["portfolio","finance","risk","benefits","decisions"],"recipients":[]}'::jsonb,
  'Governance board pack and telecom compute (migration 11722). Off by default.', NULL, now())
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.board_pack_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"enabled":false,"cadence":"monthly","day_of_month":1,"hour_utc":6,"format":"markdown","sections":["portfolio","finance","risk","benefits","decisions"],"recipients":[]}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'reports.board_pack';
  RETURN jsonb_build_object('settings', d || coalesce(s.value,'{}'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END, 'updated_by', s.updated_by);
END $$;
CREATE OR REPLACE FUNCTION public.admin_save_board_pack_settings(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key,value,description,updated_at) VALUES ('reports.board_pack','{}'::jsonb,'Board pack (11722). Off by default.',now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.board_pack' FOR UPDATE;
  cur := public.board_pack_settings_json(); v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean' OR coalesce(p_value ->> 'cadence','') NOT IN ('weekly','monthly') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/','out_of_range','Board pack settings are out of range.')));
  END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.board_pack';
  PERFORM public.log_audit_write('board_pack_settings_update','setting','reports.board_pack',cur -> 'settings',p_value,btrim(p_reason));
  RETURN public.board_pack_settings_json();
END $$;
CREATE OR REPLACE FUNCTION public.board_packs_json() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.generated_at DESC), '[]'::jsonb) FROM public.pmo_board_packs b $$;
CREATE OR REPLACE FUNCTION public.board_pack_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_board_packs;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  INSERT INTO public.pmo_board_packs (code,title_en,title_ar,period,sections,rendered,generated_at,generated_by)
  VALUES (p->>'code',p->>'title_en',p->>'title_ar',p->>'period',coalesce(p->'sections','[]'::jsonb),p->>'rendered',
    coalesce((p->>'generated_at')::timestamptz,now()),public.app_actor())
  ON CONFLICT (code) DO UPDATE SET title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,period=EXCLUDED.period,
    sections=EXCLUDED.sections,rendered=EXCLUDED.rendered,generated_at=EXCLUDED.generated_at,generated_by=EXCLUDED.generated_by
  RETURNING * INTO r;
  PERFORM public.log_audit_write('board_pack_render','pmo_board_pack',r.code,NULL,jsonb_build_object('period',r.period),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_telecom_metrics_compute(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE visible uuid[]; h text; vals jsonb := '{}'::jsonb; k text; v numeric; num numeric; den numeric;
DECLARE planned numeric; actual numeric; trailing_n numeric;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR p_scope_key <> 'all' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key','invalid','''all'' for the telecom keys.'))));
  END IF;
  visible := coalesce(public.pmo_member_project_ids(actor), '{}'::uuid[]);
  h := md5(coalesce(array_to_string(visible, ','), '') || '|telecom|' || ref::text);
  SELECT count(*) FILTER (WHERE overall_status <> 'cancelled'),
         count(*) FILTER (WHERE overall_status = 'completed'),
         count(*) FILTER (WHERE overall_status = 'completed' AND updated_at >= ref - interval '28 days')
    INTO planned, actual, trailing_n FROM public.sites s WHERE s.project_id = ANY (visible) AND s.is_active;
  FOR k, v, num, den IN
    SELECT 'on_air_planned', planned, planned, planned
    UNION ALL SELECT 'on_air_actual', actual, actual, planned
    UNION ALL SELECT 'on_air_rate_pct', CASE WHEN planned > 0 THEN round(100 * actual / planned, 2) ELSE 0 END, actual, planned
    UNION ALL SELECT 'on_air_forecast', least(planned, actual + round(trailing_n / 4.0 * 4)), actual, planned
    UNION ALL SELECT 'grid_power_ready_pct', x.pct, x.num, x.den FROM (SELECT count(*) FILTER (WHERE scope_gecol_power = 'yes' AND overall_status = 'completed')::numeric AS num,
      count(*) FILTER (WHERE scope_gecol_power = 'yes')::numeric AS den,
      CASE WHEN count(*) FILTER (WHERE scope_gecol_power = 'yes') > 0 THEN round(100.0 * count(*) FILTER (WHERE scope_gecol_power = 'yes' AND overall_status = 'completed') / count(*) FILTER (WHERE scope_gecol_power = 'yes'), 2) END AS pct
      FROM public.sites s WHERE s.project_id = ANY (visible) AND s.is_active) x
    UNION ALL SELECT 'optical_fiber_ready_pct', x.pct, x.num, x.den FROM (SELECT count(*) FILTER (WHERE scope_hlc_fiber = 'yes' AND overall_status = 'completed')::numeric AS num,
      count(*) FILTER (WHERE scope_hlc_fiber = 'yes')::numeric AS den,
      CASE WHEN count(*) FILTER (WHERE scope_hlc_fiber = 'yes') > 0 THEN round(100.0 * count(*) FILTER (WHERE scope_hlc_fiber = 'yes' AND overall_status = 'completed') / count(*) FILTER (WHERE scope_hlc_fiber = 'yes'), 2) END AS pct
      FROM public.sites s WHERE s.project_id = ANY (visible) AND s.is_active) x
    UNION ALL SELECT 'cw_complete_pct', x.pct, x.num, x.den FROM (SELECT count(*) FILTER (WHERE (scope_tower_erection = 'yes' OR scope_site_adaption = 'yes') AND overall_status = 'completed')::numeric AS num,
      count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes')::numeric AS den,
      CASE WHEN count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes') > 0 THEN round(100.0 * count(*) FILTER (WHERE (scope_tower_erection = 'yes' OR scope_site_adaption = 'yes') AND overall_status = 'completed') / count(*) FILTER (WHERE scope_tower_erection = 'yes' OR scope_site_adaption = 'yes'), 2) END AS pct
      FROM public.sites s WHERE s.project_id = ANY (visible) AND s.is_active) x
    UNION ALL SELECT 'te_complete_pct', x.pct, x.num, x.den FROM (SELECT count(*) FILTER (WHERE scope_te_full = 'yes' AND overall_status = 'completed')::numeric AS num,
      count(*) FILTER (WHERE scope_te_full = 'yes')::numeric AS den,
      CASE WHEN count(*) FILTER (WHERE scope_te_full = 'yes') > 0 THEN round(100.0 * count(*) FILTER (WHERE scope_te_full = 'yes' AND overall_status = 'completed') / count(*) FILTER (WHERE scope_te_full = 'yes'), 2) END AS pct
      FROM public.sites s WHERE s.project_id = ANY (visible) AND s.is_active) x
    UNION ALL SELECT 'hoto_complete_pct', CASE WHEN planned > 0 THEN round(100 * actual / planned, 2) END, actual, planned
    UNION ALL SELECT 'contractor_on_air_share_pct', x.pct, x.num, x.den FROM (SELECT count(*) FILTER (WHERE cw_delivery_model = 'outsourced' AND overall_status = 'completed')::numeric AS num,
      count(*) FILTER (WHERE overall_status = 'completed')::numeric AS den,
      CASE WHEN count(*) FILTER (WHERE overall_status = 'completed') > 0 THEN round(100.0 * count(*) FILTER (WHERE cw_delivery_model = 'outsourced' AND overall_status = 'completed') / count(*) FILTER (WHERE overall_status = 'completed'), 2) END AS pct
      FROM public.sites s WHERE s.project_id = ANY (visible) AND s.is_active) x
    UNION ALL SELECT 'contractor_late_pct', x.pct, x.num, x.den FROM (SELECT count(*) FILTER (WHERE cw_delivery_model = 'outsourced' AND overall_status = 'on_hold')::numeric AS num,
      count(*) FILTER (WHERE cw_delivery_model = 'outsourced' AND overall_status <> 'cancelled')::numeric AS den,
      CASE WHEN count(*) FILTER (WHERE cw_delivery_model = 'outsourced' AND overall_status <> 'cancelled') > 0 THEN round(100.0 * count(*) FILTER (WHERE cw_delivery_model = 'outsourced' AND overall_status = 'on_hold') / count(*) FILTER (WHERE cw_delivery_model = 'outsourced' AND overall_status <> 'cancelled'), 2) END AS pct
      FROM public.sites s WHERE s.project_id = ANY (visible) AND s.is_active) x
  LOOP
    INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash, computed_by, contributor, definition_version, status, unavailable_reason, coverage_num, coverage_den)
    VALUES (p_scope_key, k, ref, coalesce(v, 0), h, actor, 'pmo_telecom_metrics_compute',
      (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = k),
      CASE WHEN v IS NULL THEN 'unavailable' ELSE 'available' END,
      CASE WHEN v IS NULL THEN 'no sites in this scope' ELSE NULL END, num, den)
    ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value, inputs_hash = EXCLUDED.inputs_hash,
      computed_at = now(), computed_by = EXCLUDED.computed_by, contributor = EXCLUDED.contributor,
      definition_version = EXCLUDED.definition_version, status = EXCLUDED.status, unavailable_reason = EXCLUDED.unavailable_reason,
      coverage_num = EXCLUDED.coverage_num, coverage_den = EXCLUDED.coverage_den;
    vals := vals || jsonb_build_object(k, v);
  END LOOP;
  -- cost_per_on_air: not recomputable until finance cost lands (9647 dependency).
  INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash, computed_by, contributor, definition_version, status, unavailable_reason, coverage_num, coverage_den)
  VALUES (p_scope_key, 'cost_per_on_air', ref, 0, h, actor, 'pmo_telecom_metrics_compute',
    (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = 'cost_per_on_air'),
    'unavailable', 'finance cost carrier', NULL, NULL)
  ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = 0, inputs_hash = EXCLUDED.inputs_hash, computed_at = now(),
    computed_by = EXCLUDED.computed_by, contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version,
    status = 'unavailable', unavailable_reason = 'finance cost carrier', coverage_num = NULL, coverage_den = NULL;
  vals := vals || jsonb_build_object('cost_per_on_air', NULL);
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'computed_at', now(), 'inputs_hash', h, 'metrics', vals,
    'basis', 'completed sites as On-Air actual; scope flags for grid_power/optical_fiber/CW/TE; outsourced CW model as contractor');
END $$;
DO $$
DECLARE f text;
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_board_packs ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_board_packs FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_board_packs_definer ON public.pmo_board_packs';
  EXECUTE 'CREATE POLICY pmo_board_packs_definer ON public.pmo_board_packs FOR ALL TO pmis_definer USING (true) WITH CHECK (true)';
  EXECUTE 'ALTER TABLE public.pmo_board_packs OWNER TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.pmo_board_packs TO pmis_reset_owner'; END IF;
  FOREACH f IN ARRAY ARRAY['board_pack_settings_json()','admin_save_board_pack_settings(jsonb,text,integer)',
    'board_packs_json()','board_pack_save(jsonb)','pmo_telecom_metrics_compute(text,date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f); END IF;
  END LOOP;
END $$;

-- Data reset (0152): board packs are generated records, DELETE with the sites part
-- (docs/ops/data-reset.md). Patched in place next to baseline_entries; appending after
-- that row keeps the 9930 anchor sequence intact.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_board_packs''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ' (''pmo_board_packs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

-- The plan row alone is not enough: data_reset_core also refuses a delete table
-- with no place in its delete order (ord). Board packs have no cascade parent,
-- so they take an explicit place right before baseline_entries (their plan row
-- neighbour), keeping the baseline_entries/baseline_versions marker that 1181
-- anchors on intact. Patched in place, idempotent, first match only.
DO $$
DECLARE def text; anchor text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''pmo_board_packs''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries delete-order anchor was not found'; END IF;
    def := regexp_replace(def, anchor, '''pmo_board_packs'', ''baseline_entries'', ''baseline_versions'',');
    EXECUTE def;
  END IF;
END $$;
