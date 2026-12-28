-- 12935_handover_pm_plan_shape: AUTO-11 tail. om_pm_plans is owned by the
-- O&M operations carrier, so its shape is dynamic here: the ensure door
-- assumed a code column and raised on any required column it did not know,
-- failing the whole handover-assets apply. Now: the shape door reports the
-- live columns and the required ones this door cannot fill; ensure returns
-- 'pm_plans_absent' (counted pending, never a raise) when the shape blocks
-- it, and dedupes by code when present, else by asset+title when present.
-- Guarded whole-body EXECUTE like 12892 (byte order before O&M carriers).
-- Mirror: db/sql/12935_handover_pm_plan_shape.sql (byte-identical).
DO $t12935$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL
     OR to_regclass('public.om_pm_templates') IS NULL THEN RETURN; END IF;
  EXECUTE $t12935body$
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.handover_pm_plan_shape_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cols text[]; required text[]; known text[] := ARRAY[
  'id','code','region_id','project_id','site_id','asset_id','asset_class',
  'name_en','title_en','job_title','priority','interval_days','first_due_at',
  'next_due_at','required_skills','active','status','is_template',
  'created_by','updated_by','created_at','updated_at'];
BEGIN
  IF to_regclass('public.om_pm_plans') IS NULL THEN
    RETURN jsonb_build_object('present', false, 'columns', '[]'::jsonb,
      'blocking_required', '[]'::jsonb, 'can_execute', false);
  END IF;
  SELECT array_agg(c.column_name ORDER BY c.column_name) INTO cols
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'om_pm_plans'
     AND pc.relkind IN ('r', 'p');
  SELECT coalesce(array_agg(c.column_name ORDER BY c.column_name), '{}') INTO required
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'om_pm_plans'
     AND pc.relkind IN ('r', 'p')
     AND c.is_nullable = 'NO' AND c.column_default IS NULL
     AND NOT (c.column_name = ANY (known));
  RETURN jsonb_build_object('present', true, 'columns', to_jsonb(cols),
    'blocking_required', to_jsonb(required),
    'dedupe_by', CASE WHEN 'code' = ANY (cols) THEN 'code'
                      WHEN 'asset_id' = ANY (cols) THEN 'asset_title'
                      ELSE 'none' END,
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.handover_pm_plan_ensure(
  p_batch public.handover_batches, p_asset uuid, p_asset_type text,
  p_template public.om_pm_templates) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  shape jsonb := public.handover_pm_plan_shape_json();
  cols text[]; code text; due timestamptz; sql text; vals text; n int;
BEGIN
  IF NOT coalesce((shape ->> 'present')::boolean, false) THEN
    RETURN 'pm_plans_absent';
  END IF;
  IF jsonb_array_length(coalesce(shape -> 'blocking_required', '[]'::jsonb)) > 0 THEN
    RETURN 'pm_plans_absent';
  END IF;
  SELECT array_agg(x) INTO cols FROM jsonb_array_elements_text(shape -> 'columns') x;
  code := left('ho-' || substr(md5(p_asset::text || ':' || p_template.id::text), 1, 24), 60);
  due := coalesce(p_batch.pac_date, p_batch.hoto_date, public.cal_today())
         + make_interval(days => p_template.interval_days);
  IF 'code' = ANY (cols) THEN
    EXECUTE 'SELECT count(*) FROM public.om_pm_plans WHERE code = $1' INTO n USING code;
    IF n > 0 THEN RETURN 'existing'; END IF;
  ELSIF 'asset_id' = ANY (cols) THEN
    EXECUTE 'SELECT count(*) FROM public.om_pm_plans WHERE asset_id = $1'
      INTO n USING p_asset;
    IF n > 0 THEN RETURN 'existing'; END IF;
  END IF;
  sql := 'INSERT INTO public.om_pm_plans ('; vals := 'VALUES (';
  IF 'code' = ANY (cols) THEN sql := sql || 'code, '; vals := vals || '$1, '; END IF;
  IF 'region_id' = ANY (cols) THEN sql := sql || 'region_id, '; vals := vals || '$2, '; END IF;
  IF 'project_id' = ANY (cols) THEN sql := sql || 'project_id, '; vals := vals || '$3, '; END IF;
  IF 'site_id' = ANY (cols) THEN sql := sql || 'site_id, '; vals := vals || '$4, '; END IF;
  IF 'asset_id' = ANY (cols) THEN sql := sql || 'asset_id, '; vals := vals || '$5, '; END IF;
  IF 'asset_class' = ANY (cols) THEN sql := sql || 'asset_class, '; vals := vals || '$6, '; END IF;
  IF 'name_en' = ANY (cols) THEN sql := sql || 'name_en, '; vals := vals || '$7, '; END IF;
  IF 'title_en' = ANY (cols) THEN sql := sql || 'title_en, '; vals := vals || '$7, '; END IF;
  IF 'job_title' = ANY (cols) THEN sql := sql || 'job_title, '; vals := vals || '$7, '; END IF;
  IF 'priority' = ANY (cols) THEN sql := sql || 'priority, '; vals := vals || '$8, '; END IF;
  IF 'interval_days' = ANY (cols) THEN sql := sql || 'interval_days, '; vals := vals || '$9, '; END IF;
  IF 'first_due_at' = ANY (cols) THEN sql := sql || 'first_due_at, '; vals := vals || '$10, '; END IF;
  IF 'next_due_at' = ANY (cols) THEN sql := sql || 'next_due_at, '; vals := vals || '$10, '; END IF;
  IF 'required_skills' = ANY (cols) THEN sql := sql || 'required_skills, '; vals := vals || '$11, '; END IF;
  IF 'active' = ANY (cols) THEN sql := sql || 'active, '; vals := vals || 'true, '; END IF;
  IF 'status' = ANY (cols) THEN sql := sql || 'status, '; vals := vals || '''active'', '; END IF;
  IF 'is_template' = ANY (cols) THEN sql := sql || 'is_template, '; vals := vals || 'false, '; END IF;
  IF 'created_by' = ANY (cols) THEN sql := sql || 'created_by, '; vals := vals || '$12, '; END IF;
  IF 'updated_by' = ANY (cols) THEN sql := sql || 'updated_by, '; vals := vals || '$12, '; END IF;
  sql := rtrim(sql, ', ') || ') ' || rtrim(vals, ', ') || ')';
  EXECUTE sql USING code, p_batch.region_id, p_batch.project_id, p_batch.site_id,
    p_asset, p_asset_type, p_template.title, p_template.priority,
    p_template.interval_days, due, p_template.skills, public.app_actor();
  RETURN 'created';
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['handover_pm_plan_shape_json()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
$t12935body$;
END $t12935$;
