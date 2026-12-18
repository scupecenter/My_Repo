-- 9469_session_readers_proof: ui_effective_brand and ui_effective_prefs check a signed context (door rule).
--
-- WHY. They return the design and appearance a person sees (own choice, else the organization default) and were executable by the application role with no check.
--
-- WHAT THIS CHANGES. One guard at the top of each plpgsql body, patched in place with pg_get_functiondef; nothing else. Refusal is 42501.
--   gate = a signed-in person (app_actor: the users.repo reads run in the authenticated request transaction) OR the signed job 'session'
--   (SessionService.load and loadUser read the user before any context exists; they now run in a transaction that opens it).
-- Mirror: db/sql/9469_session_readers_proof.sql (kept identical to prisma/migrations/9469_session_readers_proof/migration.sql).

DO $$
DECLARE
  spec text[][] := ARRAY[
    ARRAY['public.ui_effective_brand(text)', 'plpgsql', 'public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get(''job_name''), '''') = ''session''', 'ui_effective_brand: a signed-in person or the signed session job context is required'],
    ARRAY['public.ui_effective_prefs(jsonb)', 'plpgsql', 'public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get(''job_name''), '''') = ''session''', 'ui_effective_prefs: a signed-in person or the signed session job context is required']
  ];
  i integer; def text; kind text; guard text; head text; body text; m text[]; nd text;
BEGIN
  FOR i IN 1..array_length(spec, 1) LOOP
    def := pg_get_functiondef(spec[i][1]::regprocedure);
    IF def IS NULL THEN RAISE EXCEPTION '9469: % not found', spec[i][1]; END IF;
    IF position(spec[i][4] IN def) > 0 THEN CONTINUE; END IF; -- already guarded
    kind := spec[i][2];
    guard := format(E'  IF NOT (%s) THEN\n    RAISE EXCEPTION ''%s'' USING ERRCODE = ''insufficient_privilege'';\n  END IF;', spec[i][3], spec[i][4]);
    IF kind = 'plpgsql' THEN
      IF def !~ 'LANGUAGE plpgsql' THEN RAISE EXCEPTION '9469: % is not plpgsql', spec[i][1]; END IF;
      nd := regexp_replace(def, E'\nBEGIN\n', E'\nBEGIN\n' || replace(guard, '\', '\\') || E'\n');
    ELSE
      IF def !~ 'LANGUAGE sql' THEN RAISE EXCEPTION '9469: % is not LANGUAGE sql', spec[i][1]; END IF;
      m := regexp_match(def, E'^(.*?\n)AS (\\$[a-z_]*\\$)(.*)\\2\\s*$', 's');
      IF m IS NULL THEN RAISE EXCEPTION '9469: cannot split %', spec[i][1]; END IF;
      head := replace(m[1], 'LANGUAGE sql', 'LANGUAGE plpgsql');
      body := regexp_replace(btrim(m[3], E' \n\t'), ';\s*$', '');
      nd := head || E'AS $function$\n' || CASE WHEN kind = 'table' THEN E'#variable_conflict use_column\n' ELSE '' END
            || E'BEGIN\n' || guard || E'\n  ' || CASE WHEN kind = 'table' THEN 'RETURN QUERY ' ELSE 'RETURN (' END || body
            || CASE WHEN kind = 'table' THEN E';\n' ELSE E');\n' END || E'END $function$';
    END IF;
    EXECUTE nd;
  END LOOP;
END $$;
