-- 9792: restore the internal privilege needed by the existing audited value-map replace door (9570).
-- The door deletes only the selected link's previous mappings before writing the replacement set.
-- Use the established definer alias; the normal app_grants.sql step runs 9403's role sweep, which
-- copies this grant to the runtime definer. No app, PUBLIC, reset role, policy or door change.
GRANT DELETE ON TABLE public.integration_value_maps TO pmis_definer;

-- The INSERT SELECT sees both the PL/pgSQL validation variable r and the JSON row column r.
-- Qualify only the source expressions. Preserve the validated function body, owner and privileges.
DO $$
DECLARE
  target regprocedure := 'public.admin_save_integration_value_maps(uuid,jsonb,text,integer)'::regprocedure;
  def text := pg_get_functiondef(target);
  anchor constant text := $old$SELECT p_link, r ->> 'field_code', coalesce(r ->> 'map_kind', 'value'), r ->> 'from_value', r ->> 'to_value',
         (r ->> 'precision')::int, ord - 1
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS x(r, ord);$old$;
  revised constant text := $new$SELECT p_link, x.r ->> 'field_code', coalesce(x.r ->> 'map_kind', 'value'), x.r ->> 'from_value', x.r ->> 'to_value',
         (x.r ->> 'precision')::int, x.ord - 1
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS x(r, ord);$new$;
BEGIN
  IF position(revised IN def) = 0 THEN
    IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) / length(anchor) <> 1 THEN
      RAISE EXCEPTION '9792: expected one value-map replacement source anchor';
    END IF;
    EXECUTE replace(def, anchor, revised);
  END IF;
  def := pg_get_functiondef(target);
  IF position(revised IN def) = 0 OR position(anchor IN def) <> 0 THEN
    RAISE EXCEPTION '9792: value-map replacement source qualification did not land';
  END IF;
END $$;
