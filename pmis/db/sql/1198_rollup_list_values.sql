-- 1198 (LH-7 follow-up, roll-up values in lists): lets a register list show, sort, filter and export a stored roll-up (1192) as a column.
-- Additive only: two read functions, no table, policy, grant of a table or permission rule changes.
--   1. rollup_value_of(code, entity): the stored value of one roll-up for one host record (entity id), as jsonb. It applies the same read rule as
--      rollup_values_for: NULL (nothing to show) when the caller does not hold the view right of the source register for all regions, or may not read the
--      host record. It never refreshes: the caller drains the queue first (rollup_refresh), so a sort or a filter is not behind a known change.
--   2. rollup_columns_for(register): the roll-ups of a host register that the caller may use as a column (not withheld), for the register definition payload.
--   3. sv_check_tree: a saved view may name a roll-up field (rollup:<code>) in its filter. Only the accepted spelling of a field id widens; whether the field
--      exists and whether the caller may use it is still decided when the filter is compiled (the register's field list leaves a withheld roll-up out).
-- A host with no linked record has no stored value (NULL): it shows empty, sorts last and does not match a filter on the value.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION rollup_value_of(p_code text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.rollup_defs%ROWTYPE; v jsonb;
BEGIN
  SELECT * INTO d FROM public.rollup_defs WHERE code = p_code AND is_active;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF public.wf_actor_regions((SELECT module_key FROM public.register_definitions WHERE register_key = d.source_register), 'view') IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.entity_id = p_entity AND r.register_key = d.host_register AND public.app_region_read(r.is_global, r.region_id)) THEN RETURN NULL; END IF;
  SELECT x.value INTO v FROM public.rollup_values x WHERE x.def_code = p_code AND x.host_entity = p_entity;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION rollup_columns_for(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('code', d.code, 'name_en', d.name_en, 'name_ar', d.name_ar, 'agg', d.agg,
           'type', CASE WHEN d.agg IN ('count', 'sum', 'percent_done') THEN 'number' ELSE 'text' END, 'source_register', d.source_register) ORDER BY d.sort_order, d.code), '[]'::jsonb)
    FROM public.rollup_defs d
   WHERE d.is_active AND d.host_register = p_register
     AND public.wf_actor_regions((SELECT g.module_key FROM public.register_definitions g WHERE g.register_key = d.source_register), 'view') IS NULL
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['rollup_value_of(text,uuid)', 'rollup_columns_for(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.rollup_value_of(text, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.rollup_columns_for(text) TO pmis_app;
  END IF;
END $$;

-- 3. the saved-view check accepts the field id rollup:<code> (same pattern as the API compiler, FIELD_ID).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.sv_check_tree(jsonb)'::regprocedure);
  IF position('rollup:' IN def) = 0 THEN
    IF position('m:[0-9]{1,4})$' IN def) = 0 THEN RAISE EXCEPTION 'sv_check_tree: the field pattern was not found'; END IF;
    def := replace(def, 'm:[0-9]{1,4})$', 'm:[0-9]{1,4}|rollup:[a-z][a-z0-9_]{1,40})$');
    EXECUTE def;
  END IF;
END $$;
