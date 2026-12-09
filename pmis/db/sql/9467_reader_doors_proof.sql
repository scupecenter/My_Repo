-- 9467_reader_doors_proof: the settings readers that the API calls check a signed context (door rule).
--
-- WHY. job_enabled, time_cfg, tpl_task_mode, login_page_public, login_page_bg, ui_asset_public_state, ui_asset_public and ui_product_name_public were
-- executable by the application role with no check in the body.
--
-- WHAT THIS CHANGES. One guard at the top of each body; nothing else. The live definitions are patched in place with pg_get_functiondef; the LANGUAGE sql
-- ones become plpgsql with the same single SELECT ('#variable_conflict use_column' on the TABLE one). Owners, REVOKE and GRANT stay. Refusal is 42501.
--   job_enabled, time_cfg, tpl_task_mode   a signed-in person (app_actor) or any signed job context (post-auth readers)
--   login_page_public, login_page_bg       signed job 'login_page' (public routes, no session: the service opens it in its own transaction)
--   ui_asset_public_state, ui_asset_public   signed job 'ui_public' (public routes, same way)
--   ui_product_name_public                   signed job 'ui_public' or a signed-in person (admin_set_ui_product_name calls it with the admin's context)
-- Not in this migration (reported): ui_effective_brand, ui_effective_prefs (read in the session lookup before any context exists; wide USER_SELECT use) and ui_pref_options.
-- Mirror: db/sql/9467_reader_doors_proof.sql (kept identical to prisma/migrations/9467_reader_doors_proof/migration.sql).

DO $$
DECLARE
  spec text[][] := ARRAY[
    ARRAY['public.job_enabled(text)', 'scalar', 'public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get(''job_name''), '''') <> ''''', 'job_enabled: a signed-in person or a signed job context is required'],
    ARRAY['public.time_cfg()', 'scalar', 'public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get(''job_name''), '''') <> ''''', 'time_cfg: a signed-in person or a signed job context is required'],
    ARRAY['public.tpl_task_mode(text)', 'scalar', 'public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get(''job_name''), '''') <> ''''', 'tpl_task_mode: a signed-in person or a signed job context is required'],
    ARRAY['public.login_page_public()', 'plpgsql', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''login_page''', 'login_page_public: the signed login_page job context is required'],
    ARRAY['public.login_page_bg(integer)', 'table', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''login_page''', 'login_page_bg: the signed login_page job context is required'],
    ARRAY['public.ui_asset_public_state()', 'scalar', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''ui_public''', 'ui_asset_public_state: the signed ui_public job context is required'],
    ARRAY['public.ui_asset_public(text)', 'table', 'coalesce(public.app_ctx_get(''job_name''), '''') = ''ui_public''', 'ui_asset_public: the signed ui_public job context is required'],
    ARRAY['public.ui_product_name_public()', 'plpgsql', 'public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get(''job_name''), '''') = ''ui_public''', 'ui_product_name_public: a signed-in person or the signed ui_public job context is required']
  ];
  i integer; def text; kind text; guard text; head text; body text; m text[]; nd text;
BEGIN
  FOR i IN 1..array_length(spec, 1) LOOP
    def := pg_get_functiondef(spec[i][1]::regprocedure);
    IF def IS NULL THEN RAISE EXCEPTION '9467: % not found', spec[i][1]; END IF;
    IF position(spec[i][4] IN def) > 0 THEN CONTINUE; END IF; -- already guarded
    kind := spec[i][2];
    guard := format(E'  IF NOT (%s) THEN\n    RAISE EXCEPTION ''%s'' USING ERRCODE = ''insufficient_privilege'';\n  END IF;', spec[i][3], spec[i][4]);
    IF kind = 'plpgsql' THEN
      IF def !~ 'LANGUAGE plpgsql' THEN RAISE EXCEPTION '9467: % is not plpgsql', spec[i][1]; END IF;
      nd := regexp_replace(def, E'\nBEGIN\n', E'\nBEGIN\n' || replace(guard, '\', '\\') || E'\n');
    ELSE
      IF def !~ 'LANGUAGE sql' THEN RAISE EXCEPTION '9467: % is not LANGUAGE sql', spec[i][1]; END IF;
      m := regexp_match(def, E'^(.*?\n)AS (\\$[a-z_]*\\$)(.*)\\2\\s*$', 's');
      IF m IS NULL THEN RAISE EXCEPTION '9467: cannot split %', spec[i][1]; END IF;
      head := replace(m[1], 'LANGUAGE sql', 'LANGUAGE plpgsql');
      body := regexp_replace(btrim(m[3], E' \n\t'), ';\s*$', '');
      nd := head || E'AS $function$\n' || CASE WHEN kind = 'table' THEN E'#variable_conflict use_column\n' ELSE '' END
            || E'BEGIN\n' || guard || E'\n  ' || CASE WHEN kind = 'table' THEN 'RETURN QUERY ' ELSE 'RETURN (' END || body
            || CASE WHEN kind = 'table' THEN E';\n' ELSE E');\n' END || E'END $function$';
    END IF;
    EXECUTE nd;
  END LOOP;
END $$;
