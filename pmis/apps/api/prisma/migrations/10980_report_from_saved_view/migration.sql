-- 10980_report_from_saved_view (2026-12-12): report/template from a saved view in one click.
-- Mirror: db/sql/10980_report_from_saved_view.sql (kept byte-identical).
-- WHAT. POST /reports/designs/from-view (report_design_from_view) reads the caller's saved view through
-- sv_get (the view's own visibility, scrubbing and region rules decide), turns its filters/columns/sort
-- into a saved report design (10810, options only, no figures) and answers the one-click run payload plus
-- a template descriptor for the template/export door. Settings reports.from_saved_view: enabled off by
-- default, notify_on_create off with empty central channels, bilingual labels. A shared design never
-- widens what anyone sees: the run still reads under the runner's own grants.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('reports.from_saved_view', '{"enabled":false,"notify_on_create":false,"channels":[],"label_en":"Report from saved view","label_ar":"تقرير من عرض محفوظ"}'::jsonb,
   '10980: report/template from a saved view in one click, off by default.', now())
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.report_from_view_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"enabled":false,"notify_on_create":false,"channels":[]}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key='reports.from_saved_view'), '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.report_design_from_view(p_view_id uuid, p_report_key text, p_name text, p_shared boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.report_from_view_cfg(); a uuid := public.app_actor(); v jsonb; opts jsonb; rec public.report_designs%ROWTYPE; nm text;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail','Report from saved view is off in Settings (reports.from_saved_view).'));
  END IF;
  v := public.sv_get(p_view_id);
  IF v IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  nm := coalesce(nullif(btrim(coalesce(p_name,'')),''), nullif(btrim(coalesce(v ->> 'name','')),''), 'Saved view report');
  opts := jsonb_build_object('source_view_id', p_view_id, 'screen_key', v ->> 'screen_key',
    'filters', coalesce(v -> 'filters','{}'::jsonb), 'columns', coalesce(v -> 'columns','{}'::jsonb),
    'sort', coalesce(v -> 'sort','[]'::jsonb));
  IF pg_column_size(opts) > 8000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/view_id','too_large','The saved view options are too large for a report design.')));
  END IF;
  IF (SELECT count(*) FROM public.report_designs d WHERE d.owner_id=a AND d.removed_at IS NULL) >= 30 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name','too_many','At most 30 saved designs per person.')));
  END IF;
  INSERT INTO public.report_designs (owner_id, report_key, name, options, shared)
  VALUES (a, btrim(p_report_key), left(nm,80), opts, coalesce(p_shared,false)) RETURNING * INTO rec;
  PERFORM public.log_audit_write('report_design_from_view','report_design',rec.id::text,NULL,
    jsonb_build_object('report',rec.report_key,'source_view_id',p_view_id,'shared',rec.shared),NULL);
  RETURN jsonb_build_object('design', public.report_design_json(rec,a), 'settings', cfg,
    'run', jsonb_build_object('method','POST','path','/reports/ready/' || rec.report_key || '/run','body',opts),
    'template', jsonb_build_object('kind','report_design','design_id',rec.id,'name',rec.name,
      'label_en','Report from saved view','label_ar','تقرير من عرض محفوظ'),
    'notification', jsonb_build_object('event','report_design_from_view','enabled',(cfg ->> 'notify_on_create')::boolean,'channels',cfg -> 'channels'));
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_from_view_cfg()','report_design_from_view(uuid,text,text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.report_from_view_cfg(), public.report_design_from_view(uuid,text,text,boolean) TO pmis_app';
  END IF;
END $$;
