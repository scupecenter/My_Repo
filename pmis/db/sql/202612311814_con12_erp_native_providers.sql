-- 202612311814_con12_erp_native_providers (CON-12): Dynamics/Odoo/NetSuite
-- native adapters + shared OAuth client-credentials. Config lives in the
-- existing erp integration config (Settings screen); secrets stay sealed.
-- This migration seeds the OFF registry note and the object-map door.
-- Mirror: db/sql/202612311814_con12_erp_native_providers.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.erp_object_maps (
  provider text NOT NULL CHECK (provider IN ('dynamics','odoo','netsuite')),
  object_key text NOT NULL CHECK (object_key IN
    ('purchase_order','goods_receipt','invoice','payment',
     'cost_centre','project_code','vendor','employee')),
  entity text NOT NULL, code_field text NOT NULL, name_field text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, object_key));
ALTER TABLE public.erp_object_maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.erp_object_maps FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
       AND tablename='erp_object_maps' AND policyname='erp_object_maps_definer') THEN
    CREATE POLICY erp_object_maps_definer ON public.erp_object_maps
      TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
  END IF;
END $$;
REVOKE ALL ON public.erp_object_maps FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.erp_object_map_save(
  p_provider text, p_object text, p_entity text,
  p_code_field text, p_name_field text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: System Admin edits one object map section at a time.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_entity !~ '^[A-Za-z][A-Za-z0-9_.]{0,80}$'
     OR p_code_field !~ '^[A-Za-z][A-Za-z0-9_.]{0,80}$'
     OR p_name_field !~ '^[A-Za-z][A-Za-z0-9_.]{0,80}$' THEN
    PERFORM public.calc_err('validation_failed', jsonb_build_object('detail', 'entity and fields are plain identifiers'));
  END IF;
  INSERT INTO public.erp_object_maps(provider, object_key, entity, code_field, name_field)
  VALUES (p_provider, p_object, p_entity, p_code_field, p_name_field)
  ON CONFLICT (provider, object_key) DO UPDATE SET
    entity = EXCLUDED.entity, code_field = EXCLUDED.code_field,
    name_field = EXCLUDED.name_field, updated_at = now();
  RETURN public.erp_object_maps_json(p_provider);
END $$;

CREATE OR REPLACE FUNCTION public.erp_object_maps_json(p_provider text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: System Admin reads the saved object maps.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  RETURN jsonb_build_object('provider', p_provider, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('object_key', object_key, 'entity', entity,
      'code_field', code_field, 'name_field', name_field) ORDER BY object_key)
    FROM public.erp_object_maps WHERE provider = p_provider), '[]'::jsonb));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'erp_object_map_save(text,text,text,text,text,text)',
    'erp_object_maps_json(text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app', 'sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
