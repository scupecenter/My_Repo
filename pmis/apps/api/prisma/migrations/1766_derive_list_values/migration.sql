-- 1766 (LH-14 follow-up, stored derive values in lists): lets a register list show, sort, filter and export a stored derive value (1765, mode `store`) as a column.
-- Additive only: two read functions, no table, policy, grant of a table or permission rule changes. `show` rules are untouched (computed on read, never a column).
--   1. derive_value_of(rule_key, entity): the stored value of one `store` rule for one target record (entity id), as text (a party value reads as its name).
--      NULL unless the rule is enabled and in mode store, the caller may read the target record (region rule) AND holds the view right of the SOURCE register for
--      all regions (the strictest rule, same as the roll-up of 1198), so sort and filter cannot reveal order or matches of a source value the caller may not view.
--      It never refreshes: the caller drains the queue first (derive_refresh), so a sort or a filter is not behind a known change.
--   2. derive_columns_for(register): the enabled `store` rules whose target is the register and whose source register the caller may view, for the register definition payload.
--   3. sv_check_tree: a saved view may name a stored derive field (derive:<output>) in its filter (spelling only; the register's field list decides what exists).
-- A target with no source value has no stored value (NULL): it shows empty, sorts last and does not match a filter on the value.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION derive_value_of(p_rule_key text, p_entity uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; rule jsonb; v jsonb;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN NULL; END IF;
  SELECT r INTO rule FROM jsonb_array_elements(cfg -> 'rules') r
   WHERE r ->> 'key' = p_rule_key AND r ->> 'mode' = 'store' AND coalesce((r ->> 'enabled')::boolean, true) LIMIT 1;
  IF rule IS NULL THEN RETURN NULL; END IF;
  -- the strictest read rule (same as the roll-up of 1198): the caller must hold the view right of the SOURCE register for all regions, else the value is withheld
  IF public.wf_actor_regions((SELECT g.module_key FROM public.register_definitions g WHERE g.register_key = rule ->> 'source_register'), 'view') IS NOT NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.entity_id = p_entity AND r.register_key = rule ->> 'target_register' AND public.app_region_read(r.is_global, r.region_id)) THEN RETURN NULL; END IF;
  SELECT s.value INTO v FROM public.derive_stored s WHERE s.rule_key = p_rule_key AND s.target_entity = p_entity;
  IF v IS NULL THEN RETURN NULL; END IF;
  RETURN CASE WHEN jsonb_typeof(v) = 'object' THEN v ->> 'name' ELSE v #>> '{}' END;
END $$;

CREATE OR REPLACE FUNCTION derive_columns_for(p_register text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'code', r ->> 'output', 'rule_key', r ->> 'key', 'source_register', r ->> 'source_register',
           'name_en', coalesce((SELECT f.label_en FROM public.register_fields f WHERE f.register_key = r ->> 'source_register' AND f.code = r ->> 'source'),
                               initcap(replace(r ->> 'output', '_', ' '))),
           'name_ar', (SELECT f.label_ar FROM public.register_fields f WHERE f.register_key = r ->> 'source_register' AND f.code = r ->> 'source'))
         ORDER BY r ->> 'output'), '[]'::jsonb)
    FROM public.settings s, jsonb_array_elements(CASE WHEN jsonb_typeof(s.value -> 'rules') = 'array' THEN s.value -> 'rules' ELSE '[]'::jsonb END) r
   WHERE s.key = 'derive.rules' AND r ->> 'target_register' = p_register AND r ->> 'mode' = 'store' AND coalesce((r ->> 'enabled')::boolean, true)
     AND public.wf_actor_regions((SELECT g.module_key FROM public.register_definitions g WHERE g.register_key = r ->> 'source_register'), 'view') IS NULL
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['derive_value_of(text,uuid)', 'derive_columns_for(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.derive_value_of(text, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.derive_columns_for(text) TO pmis_app;
  END IF;
END $$;

-- 3. the saved-view check accepts the field id derive:<output> (same pattern as the API compiler, FIELD_ID). Written to also keep 1198's rollup:<code> if it is present.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.sv_check_tree(jsonb)'::regprocedure);
  IF position('derive:' IN def) = 0 THEN
    IF position('m:[0-9]{1,4}' IN def) = 0 THEN RAISE EXCEPTION 'sv_check_tree: the field pattern was not found'; END IF;
    def := replace(def, 'm:[0-9]{1,4}', 'm:[0-9]{1,4}|derive:[a-z][a-z0-9_]{0,40}');
    EXECUTE def;
  END IF;
END $$;
