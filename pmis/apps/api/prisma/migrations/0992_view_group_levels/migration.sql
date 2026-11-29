-- A saved view keeps its grouping (0.15.992): `columns.group` holds up to 3 column ids, outer level first (display only). A grouping column the reader
-- may not see is removed from what that reader gets and counted in `stripped_columns`, like the hidden columns of `order`, `hidden`, `width` and `rules`.
-- Additive: no table, no new function, no permission change. `sv_strip` is changed in place and idempotently (the anchor is the final RETURN).

DO $$
DECLARE def text; a text := 'RETURN jsonb_build_object(''filters'', f, ''columns'', c, ''sort'', s,';
BEGIN
  def := pg_get_functiondef('public.sv_strip(text,jsonb,jsonb,jsonb)'::regprocedure);
  IF position('''group''' IN def) = 0 THEN
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'sv_strip: the RETURN anchor was not found'; END IF;
    def := replace(def, a,
      'IF jsonb_typeof(c -> ''group'') = ''array'' THEN '
      || 'SELECT coalesce(jsonb_agg(x ORDER BY o), ''[]''::jsonb) INTO e FROM jsonb_array_elements_text(c -> ''group'') WITH ORDINALITY q(x, o) WHERE NOT public.sv_hidden_column(p_screen, x); '
      || 'SELECT gone || coalesce(array_agg(x), ARRAY[]::text[]) INTO gone FROM jsonb_array_elements_text(c -> ''group'') q(x) WHERE public.sv_hidden_column(p_screen, x); '
      || 'c := jsonb_set(c, ''{group}'', e); END IF; ' || a);
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('view_group_levels_applied', 'workflow', NULL,
        jsonb_build_object('columns_key', 'group', 'strips_hidden_columns', true),
        'Grouping levels per saved view (migration 0992, contract 0.15.992).');
